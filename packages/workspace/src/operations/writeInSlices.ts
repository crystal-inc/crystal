/**
 * How a long document write gives the thread back: one budget, one rule for
 * how much a slice may write, shared by every write that runs in slices (a
 * forest insert, a `.crystal` patch).
 */

/** How a long write gives the thread back between its slices. */
export interface WriteSlices {
  /** Time one slice may write before it yields, in ms. */
  readonly budgetMs: number;
  /** Resolves when the host has had its turn (a frame, a task). */
  readonly yield: () => Promise<void>;
  /** The transaction one slice is written in; the open one by default. */
  readonly write?: (slice: () => void) => void;
}

/**
 * Writes one slice: it calls `more()` after each unit it wrote and stops
 * when `more()` answers false, after at least one unit. Answers whether
 * work remains.
 */
export type SliceWriter = (more: () => boolean) => boolean;

/**
 * Runs `writeSlice` until it reports nothing left, yielding between slices.
 *
 * A slice's writes are published after its units return (the batch's shadow
 * rebuild, the transaction's observers): that cost is learnt per unit from the
 * slices before, and kept inside the budget with the writes. Before the first
 * one is measured, publishing a unit is taken to cost what writing it did
 * (measured on a 3.6k-node web capture: within a factor of 1.5 of it).
 */
export async function writeInSlices(
  slices: WriteSlices,
  writeSlice: SliceWriter,
): Promise<void> {
  let commitMsPerUnit = -1;
  for (;;) {
    const started = performance.now();
    const known = commitMsPerUnit >= 0;
    let written = 0;
    let writesEnded = started;
    let remains = false;
    const more = () => {
      written += 1;
      writesEnded = performance.now();
      const spent = writesEnded - started;
      return (
        (known ? spent + written * commitMsPerUnit : 2 * spent) <
        slices.budgetMs
      );
    };
    const slice = () => {
      remains = writeSlice(more);
    };
    if (slices.write) slices.write(slice);
    else slice();
    const sample =
      Math.max(0, performance.now() - writesEnded) / Math.max(1, written);
    commitMsPerUnit =
      commitMsPerUnit < 0 ? sample : commitMsPerUnit * 0.5 + sample * 0.5;
    if (!remains) return;
    await slices.yield();
  }
}
