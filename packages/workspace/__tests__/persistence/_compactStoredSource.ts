import type { ClientBatch } from '@repo/document-ops';

/** Write historical files or simulate an old writer without a production admission bypass. */
export async function writeHistoricalCompactSource(
  name: string,
  source: {
    readonly committed?: {
      readonly snapshot: Uint8Array;
      readonly headSeq: number;
      readonly revision: string;
    };
    readonly pending?: readonly ClientBatch[];
  },
): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => request.transaction!.abort();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(['state', 'log'], 'readwrite');
      if (source.committed) {
        transaction.objectStore('state').put(source.committed, 'committed');
        transaction
          .objectStore('log')
          .delete(IDBKeyRange.upperBound(source.committed.headSeq));
      }
      if (source.pending !== undefined)
        transaction.objectStore('state').put([...source.pending], 'pending');
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () =>
        reject(transaction.error);
    });
  } finally {
    db.close();
  }
}
