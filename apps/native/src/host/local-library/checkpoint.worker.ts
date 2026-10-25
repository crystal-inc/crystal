import { compactYjsJournal } from '@repo/workspace/persistence';
type CheckpointJob = Readonly<{
  operationId: string;
  streamId: string;
  throughSequence: string;
  checkpoint: Uint8Array | null;
  updates: readonly Uint8Array[];
}>;
self.onmessage = (event: MessageEvent<CheckpointJob>) => {
  const { operationId, streamId, throughSequence, checkpoint, updates } =
    event.data;
  try {
    const snapshot = compactYjsJournal(checkpoint, updates);
    self.postMessage(
      { operationId, streamId, throughSequence, snapshot },
      { transfer: [snapshot.buffer] },
    );
  } catch {
    self.postMessage({ operationId, error: 'INCOMPLETE_JOURNAL_PREFIX' });
  }
};
