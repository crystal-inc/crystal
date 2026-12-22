import { createCacheScope } from '@repo/shared';

// Decode the existing range-enabled grant in the system WebView. Never give a
// codec a filesystem path or expose an original outside the preview protocol.
async function firstFrame(src: string, lifetime: AbortSignal) {
  // A stalled media load need not fire either loadeddata or error. This bounds
  // a preview lookup even when the WebView declines to preload a paused video.
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(2000)]);
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  try {
    return await new Promise<Blob | null>((resolve) => {
      const fail = () => resolve(null);
      signal.addEventListener('abort', fail, { once: true });
      video.onerror = video.onstalled = fail;
      video.onloadeddata = () => {
        if (signal.aborted) return fail();
        const { videoWidth: w, videoHeight: h } = video;
        if (!w || !h) return fail();
        const scale = Math.min(1, 512 / w, 384 / h);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const context = canvas.getContext('2d');
          if (!context) return fail();
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(resolve, 'image/jpeg', 0.88);
        } catch {
          fail();
        }
      };
      video.src = src;
    });
  } finally {
    video.onloadeddata = video.onerror = video.onstalled = null;
    video.removeAttribute('src');
    video.load();
  }
}

/** One host principal, invalidated on a new grant URL (including mtime),
 * revocation or account retirement. Two decoders and at most 32 × 512 KiB. */
export function createLocalVideoPosters() {
  const scope = createCacheScope();
  const posters = scope.map<string, { src: string; url: string }>();
  const active = new Map<
    string,
    {
      src: string;
      controller: AbortController;
      result: Promise<string | undefined>;
    }
  >();
  function revoke(path: string) {
    active.get(path)?.controller.abort();
    active.delete(path);
    const poster = posters.get(path);
    if (poster) URL.revokeObjectURL(poster.url);
    posters.delete(path);
  }
  scope.own(() => {
    for (const path of active.keys()) revoke(path);
    for (const path of posters.keys()) revoke(path);
  });
  async function decode(path: string, src: string, signal: AbortSignal) {
    const generation = scope.capture();
    const frame = await firstFrame(src, signal);
    if (
      !frame ||
      frame.size > 512 * 1024 ||
      signal.aborted ||
      !scope.isCurrent(generation)
    )
      return undefined;
    if (posters.size >= 32) revoke(posters.keys().next().value!);
    const url = URL.createObjectURL(frame);
    posters.set(path, { src, url });
    return url;
  }
  return {
    clear: scope.clear,
    dispose: scope.dispose,
    revoke,
    async get(path: string, src: string) {
      if (scope.disposed) return undefined;
      const cached = posters.get(path);
      if (cached?.src === src) return cached.url;
      const pending = active.get(path);
      if (pending?.src === src) return pending.result;
      revoke(path);
      if (active.size >= 2) return undefined;
      const controller = new AbortController();
      const result = decode(path, src, controller.signal)
        .catch(() => undefined)
        .finally(() => {
          if (active.get(path)?.controller === controller) active.delete(path);
        });
      active.set(path, { src, controller, result });
      return result;
    },
  };
}
