function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Blob handles cross the worker boundary without cloning a full document. */
export async function hashFrozenBlob(blob: Blob): Promise<string> {
  if (typeof Worker === 'undefined') {
    // Node callers have no UI thread. Never silently fall back in a WebView.
    if (typeof process !== 'undefined' && process.release?.name === 'node') {
      return hex(
        await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
      );
    }
    throw new Error('Background document hashing is unavailable.');
  }
  const worker = new Worker(
    new URL('./hashFrozenBlob.worker.ts', import.meta.url),
    { type: 'module' },
  );
  try {
    return await new Promise<string>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<unknown>) => {
        if (typeof event.data === 'string' && /^[0-9a-f]{64}$/.test(event.data))
          resolve(event.data);
        else reject(new Error('Could not hash the frozen document.'));
      };
      worker.onerror = () =>
        reject(new Error('Could not hash the frozen document.'));
      worker.onmessageerror = () =>
        reject(new Error('Could not read the document digest.'));
      worker.postMessage(blob);
    });
  } finally {
    worker.terminate();
  }
}
