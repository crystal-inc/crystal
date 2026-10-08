import { sha256Async } from '@repo/shared';

// Native dev serves modules from HTTP inside a tauri:// document. WebKit cannot
// load a module worker across those origins, and Vite's ?worker&inline only
// embeds the worker in production builds. A Blob worker stays on the document
// origin in both dev and packaged apps.
const HASH_WORKER_SOURCE = `
self.onmessage = async (event) => {
  try {
    const digest = await self.crypto.subtle.digest(
      'SHA-256',
      await event.data.arrayBuffer(),
    );
    let hex = '';
    for (const byte of new Uint8Array(digest)) {
      hex += byte.toString(16).padStart(2, '0');
    }
    self.postMessage(hex);
  } catch {
    self.postMessage(null);
  }
};
`;

/** Hash small snapshots with WebCrypto and keep large allocations off the UI thread. */
export async function hashFrozenBlob(blob: Blob): Promise<string> {
  // Small snapshots can use native WebCrypto directly without a noticeable UI
  // task or a second large document allocation. This also keeps native sync
  // moving if WebKit cannot start a Blob worker during app restoration.
  if (blob.size <= 1024 * 1024 && globalThis.crypto?.subtle)
    return sha256Async(await blob.arrayBuffer());
  if (typeof Worker === 'undefined') {
    // Node callers have no UI thread. Never silently fall back in a WebView.
    if (typeof process !== 'undefined' && process.release?.name === 'node') {
      return sha256Async(await blob.arrayBuffer());
    }
    throw new Error('Background document hashing is unavailable.');
  }
  const workerUrl = URL.createObjectURL(
    new Blob([HASH_WORKER_SOURCE], { type: 'text/javascript' }),
  );
  try {
    const worker = new Worker(workerUrl);
    try {
      return await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Background document hashing timed out.')),
          30_000,
        );
        const finish = (result: string | Error) => {
          clearTimeout(timeout);
          if (result instanceof Error) reject(result);
          else resolve(result);
        };
        worker.onmessage = (event: MessageEvent<unknown>) => {
          if (
            typeof event.data === 'string' &&
            /^[0-9a-f]{64}$/.test(event.data)
          )
            finish(event.data);
          else finish(new Error('Could not hash the frozen document.'));
        };
        worker.onerror = () =>
          finish(new Error('Could not hash the frozen document.'));
        worker.onmessageerror = () =>
          finish(new Error('Could not read the document digest.'));
        try {
          worker.postMessage(blob);
        } catch (error) {
          finish(
            error instanceof Error
              ? error
              : new Error('Could not pass the frozen document to the worker.'),
          );
        }
      });
    } finally {
      worker.terminate();
    }
  } finally {
    URL.revokeObjectURL(workerUrl);
  }
}
