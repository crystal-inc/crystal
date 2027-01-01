import { createSameOriginModuleWorker } from '@repo/product/platform';
import { beginJournalCheckpoint } from '../pageMemory';
import type { CompactJournal } from './journalCompactor';
import checkpointWorkerUrl from './checkpoint.worker.ts?worker&url';

const DEV_WORKER_MODULE = './checkpoint.worker.ts';

/** The worker owns these loaded persisted buffers; the live Y.Doc is never captured. */
export const compactInWorker: CompactJournal = (prefix, signal) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = createSameOriginModuleWorker(
      new URL(
        import.meta.env.DEV ? DEV_WORKER_MODULE : checkpointWorkerUrl,
        import.meta.url,
      ),
      'journal-checkpoint',
    );
    const ended = beginJournalCheckpoint();
    const timeout = setTimeout(
      () => finish(new Error('CHECKPOINT_WORKER_TIMEOUT')),
      30_000,
    );
    function finish(error: unknown, snapshot?: Uint8Array) {
      clearTimeout(timeout);
      worker.terminate();
      ended();
      if (error) reject(error);
      else if (snapshot) resolve(snapshot);
    }
    signal.addEventListener('abort', () => finish(signal.reason), {
      once: true,
    });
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
