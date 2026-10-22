import type { WorkspaceJournal } from '@repo/workspace/persistence';
type Prefix = Awaited<ReturnType<WorkspaceJournal['load']>>;
export type CompactJournal = (prefix: Prefix) => Promise<Uint8Array>;
/** This registry owns pending compaction work, rather than a cache of editor state. */
export function createJournalCompactor(
  journal: WorkspaceJournal,
  compact: CompactJournal,
  budget = { maxUpdates: 128, maxBytes: 8 * 1024 * 1024 },
) {
  const streams = new Map<string, { updates: number; bytes: number }>();
  let job: Promise<void> | null = null;
  let closed = false;
  const eligible = (value: { updates: number; bytes: number }) =>
    value.updates >= budget.maxUpdates || value.bytes >= budget.maxBytes;
  function schedule() {
    if (closed || job) return;
    const next = [...streams].find(([, value]) => eligible(value));
    if (!next) return;
    const [streamId, state] = next;
    const captured = { ...state };
    job = Promise.resolve().then(async () => {
      let succeeded = false;
      try {
        const prefix = await journal.load(streamId);
        const snapshot = await compact(prefix);
        await journal.checkpoint(streamId, prefix.sequence, snapshot);
        state.updates -= captured.updates;
        state.bytes -= captured.bytes;
        succeeded = true;
      } catch {
        // The original journal remains complete. Retry on the next edit, never in a loop.
      } finally {
        job = null;
        if (succeeded) schedule();
      }
    });
  }
  async function drain() {
    while (job) await job;
  }
  return {
    appended(input: Parameters<WorkspaceJournal['append']>[0]) {
      if (closed) return;
      const state = streams.get(input.streamId) ?? { updates: 0, bytes: 0 };
      state.updates++;
      state.bytes += input.update.byteLength;
      streams.set(input.streamId, state);
      schedule();
    },
    drain,
    async close() {
      closed = true;
      await drain();
      streams.clear();
    },
  };
}
