import type {
  ReplayedCheckpoint,
  WorkspaceJournal,
  WorkspaceJournalSize,
} from '@repo/workspace/persistence';
type Prefix = Awaited<ReturnType<WorkspaceJournal['load']>>;
export interface CompactableJournal {
  size(streamId: string): Promise<WorkspaceJournalSize>;
  load(streamId: string, signal: AbortSignal): Promise<Prefix>;
  checkpoint(
    ...input: [...Parameters<WorkspaceJournal['checkpoint']>, AbortSignal]
  ): Promise<void>;
}
export type CompactJournal = (
  prefix: Prefix,
  signal: AbortSignal,
) => Promise<Uint8Array>;
/** How many budgets a held stream may grow before it compacts anyway. */
const HELD_STREAM_LIMIT = 4;
/**
 * The largest journal rebuilt while a document is open. The rebuild is a second
 * Y.Doc in the editor's own process: about 30 MB of memory per MB of journal
 * for a scene of small nodes. A larger journal waits until no document is open,
 * or until its own document replays it (`offered`).
 */
const MAX_BYTES_BESIDE_DOCUMENT = 32 * 1024 * 1024;
interface StreamState {
  /** Trailing work: since the last attempt, or all of it once measured. */
  updates: number;
  bytes: number;
  /** Budgets of trailing work this stream's next checkpoint is worth. */
  budgets: number;
  measured: boolean;
  /** Due, but too large to rebuild beside an open document. */
  waiting: boolean;
}
/** This registry owns pending compaction work, rather than a cache of editor state. */
export function createJournalCompactor(
  journal: CompactableJournal,
  compact: CompactJournal,
  budget = { maxUpdates: 128, maxBytes: 8 * 1024 * 1024 },
  maxBytesBesideDocument = MAX_BYTES_BESIDE_DOCUMENT,
) {
  const streams = new Map<string, StreamState>();
  const holds = new Map<string, number>();
  let openDocuments = 0;
  let job: Promise<void> | null = null;
  let rebuild: { alone: boolean; controller: AbortController } | null = null;
  /** Encoded from a replayed document, waiting for its turn to be stored. */
  let replayed: {
    streamId: string;
    throughSequence: string;
    snapshot: Uint8Array;
  } | null = null;
  let closed = false;
  const over = (work: { updates: number; bytes: number }, budgets: number) =>
    work.updates >= budget.maxUpdates * budgets ||
    work.bytes >= budget.maxBytes * budgets;
  const budgetsOf = (bytes: number) => Math.max(1, bytes / budget.maxBytes);
  // A hold defers a checkpoint, never forever: back-to-back holds would grow
  // the journal without bound, so a stream this far over compacts regardless.
  const allowance = (streamId: string) =>
    holds.has(streamId) ? HELD_STREAM_LIMIT : 1;
  const due = (streamId: string, state: StreamState) => {
    if (state.waiting) return openDocuments === 0 && !holds.has(streamId);
    if (!state.measured && !holds.has(streamId)) return true;
    return over(state, state.budgets * allowance(streamId));
  };
  /**
   * A checkpoint rewrites the whole stream, so it must fold work in proportion.
   * The checkpoint, or one update of a whole budget (an import), is the base:
   * rewriting it alone gains nothing, and a base of N budgets waits for N
   * budgets of trailing work. The journal stays within about twice its base.
   */
  function measure(size: WorkspaceJournalSize) {
    const importIsBase =
      size.largestUpdateBytes >= budget.maxBytes &&
      size.largestUpdateBytes > size.checkpointBytes;
    const base = importIsBase ? size.largestUpdateBytes : size.checkpointBytes;
    const total = size.checkpointBytes + size.updateBytes;
    return {
      updates: size.updateCount - (importIsBase ? 1 : 0),
      bytes: total - base,
      budgets: budgetsOf(base),
      alone: total > maxBytesBesideDocument,
    };
  }
  function stateOf(streamId: string): StreamState {
    let state = streams.get(streamId);
    if (!state) {
      state = {
        updates: 0,
        bytes: 0,
        budgets: 1,
        measured: false,
        waiting: false,
      };
      streams.set(streamId, state);
    }
    return state;
  }
  /**
   * Spent before trying: a failed attempt costs a new budget of work, and work
   * acknowledged meanwhile counts towards the next one.
   */
  function spend(state: StreamState) {
    state.updates = 0;
    state.bytes = 0;
    state.waiting = false;
    state.measured = true;
  }
  async function store({
    streamId,
    throughSequence,
    snapshot,
  }: NonNullable<typeof replayed>) {
    const controller = new AbortController();
    rebuild = { alone: false, controller };
    try {
      await journal.checkpoint(
        streamId,
        throughSequence,
        snapshot,
        controller.signal,
      );
    } finally {
      rebuild = null;
    }
  }
  async function run(streamId: string, state: StreamState) {
    spend(state);
    const size = measure(await journal.size(streamId));
    state.budgets = size.budgets;
    if (closed) return;
    if (!over(size, size.budgets * allowance(streamId))) {
      state.updates += size.updates;
      state.bytes += size.bytes;
      return;
    }
    if (size.alone && openDocuments > 0) {
      state.waiting = true;
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    rebuild = { alone: size.alone, controller };
    try {
      const prefix = await journal.load(streamId, signal);
      signal.throwIfAborted();
      const snapshot = await compact(prefix, signal);
      signal.throwIfAborted();
      // The second Y.Doc is gone: only closing still interrupts the write.
      rebuild = { alone: false, controller };
      await journal.checkpoint(streamId, prefix.sequence, snapshot, signal);
      state.budgets = budgetsOf(snapshot.byteLength);
    } catch (error) {
      // Giving way to a document is not a failure: resume once it closes.
      state.waiting = signal.aborted;
      throw error;
    } finally {
      rebuild = null;
    }
  }
  function nextWork(): (() => Promise<void>) | undefined {
    if (replayed) {
      const checkpoint = replayed;
      replayed = null;
      return () => store(checkpoint);
    }
    const next = [...streams].find(([streamId, state]) => due(streamId, state));
    if (!next) return;
    const [streamId, state] = next;
    return async () => {
      if (due(streamId, state)) await run(streamId, state);
    };
  }
  function schedule() {
    if (closed || job) return;
    const work = nextWork();
    if (!work) return;
    job = Promise.resolve().then(async () => {
      try {
        if (!closed) await work();
      } catch {
        // The original journal remains complete, and the attempt spent its budget.
      } finally {
        job = null;
        schedule();
      }
    });
  }
  async function drain() {
    while (job) await job;
  }
  return {
    /** Appends stay durable while the next checkpoint waits for every holder. */
    hold(streamId: string): () => void {
      if (closed) return () => {};
      holds.set(streamId, (holds.get(streamId) ?? 0) + 1);
      let released = false;
      return () => {
        if (released || closed) return;
        released = true;
        const remaining = holds.get(streamId)! - 1;
        if (remaining > 0) {
          holds.set(streamId, remaining);
          return;
        }
        holds.delete(streamId);
        schedule();
      };
    },
    /** A document needs the process's memory: a large rebuild gives way to it. */
    documentOpened(): () => void {
      openDocuments++;
      if (rebuild?.alone) rebuild.controller.abort();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        openDocuments--;
        schedule();
      };
    },
    appended(input: Parameters<WorkspaceJournal['append']>[0]) {
      if (closed) return;
      const state = stateOf(input.streamId);
      state.updates++;
      state.bytes += input.update.byteLength;
      schedule();
    },
    /**
     * A document that just replayed its journal is the rebuild, without a
     * second Y.Doc. This is what bounds a large journal whose owner always
     * leaves with the document open; a smaller one compacts beside it anyway.
     */
    offered({ streamId, throughSequence, size, encode }: ReplayedCheckpoint) {
      if (closed || replayed) return;
      const measured = measure(size);
      if (
        !measured.alone ||
        !over(measured, measured.budgets * allowance(streamId))
      )
        return;
      const snapshot = encode();
      if (!snapshot) return;
      const state = stateOf(streamId);
      spend(state);
      state.budgets = budgetsOf(snapshot.byteLength);
      replayed = { streamId, throughSequence, snapshot };
      schedule();
    },
    drain,
    /** A checkpoint is optional work, so closing does not sit out a rebuild. */
    async close() {
      closed = true;
      replayed = null;
      rebuild?.controller.abort();
      holds.clear();
      await drain();
      streams.clear();
    },
  };
}
