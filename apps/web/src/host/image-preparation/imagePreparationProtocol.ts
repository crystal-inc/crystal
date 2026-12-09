/**
 * Messages between the canvas and its image preparation worker, which runs
 * render-core's own preparation code (`raster_prep::remote`) on a second
 * instance of the same wasm module.
 */

/** Canvas → worker. */
export type ImagePreparationRequest =
  | {
      readonly type: 'run';
      readonly ticket: number;
      /** The job record, `raster_prep_job_words` words. */
      readonly record: Uint32Array;
      /** The registration's encoded bytes, when the worker does not hold them yet. */
      readonly bytes: ArrayBuffer | null;
    }
  | {
      readonly type: 'forget';
      readonly serialLow: number;
      readonly serialHigh: number;
    };

/** Worker → canvas. */
export type ImagePreparationReply =
  /** The module started: jobs will be answered from now on. */
  | { readonly type: 'ready' }
  /**
   * The module could not start, or stopped (a wasm panic aborts it) while
   * running `ticket`: no job will be answered again.
   */
  | { readonly type: 'broken'; readonly ticket?: number }
  /**
   * The answer to `ticket`: the encoded result, or `null` when its bytes do
   * not decode.
   */
  | {
      readonly type: 'answer';
      readonly ticket: number;
      readonly result: ArrayBuffer | null;
    };

/** The record words that name a job's registration and its bytes. */
export const RECORD = {
  ticket: 0,
  serialLow: 2,
  serialHigh: 3,
  bytesPointer: 4,
  bytesLength: 5,
} as const;

export function serialKey(serialLow: number, serialHigh: number): string {
  return `${serialHigh}:${serialLow}`;
}
