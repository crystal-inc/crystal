import type { CompactJournal } from './journalCompactor';
/** The worker owns these loaded persisted buffers; the live Y.Doc is never captured. */
export const compactInWorker: CompactJournal = (prefix) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('./checkpoint.worker.ts', import.meta.url),
      { type: 'module' },
    );
    const timeout = setTimeout(
      () => finish(new Error('CHECKPOINT_WORKER_TIMEOUT')),
      30_000,
    );
    function finish(error: Error | null, snapshot?: Uint8Array) {
      clearTimeout(timeout);
      worker.terminate();
      if (error) reject(error);
      else if (snapshot) resolve(snapshot);
    }
    worker.onmessage = (
      event: MessageEvent<{ snapshot?: Uint8Array; error?: string }>,
    ) => {
      if (event.data.snapshot instanceof Uint8Array)
        finish(null, event.data.snapshot);
      else finish(new Error('CHECKPOINT_WORKER_FAILED'));
    };
    worker.onerror = () => finish(new Error('CHECKPOINT_WORKER_FAILED'));
    worker.postMessage(
      {
        operationId: crypto.randomUUID(),
        streamId: 'prefix',
        throughSequence: prefix.sequence,
        ...prefix,
      },
      [
        ...(prefix.checkpoint ? [prefix.checkpoint.buffer] : []),
        ...prefix.updates.map((update) => update.buffer),
      ],
    );
  });
