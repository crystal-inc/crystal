/**
 * A background task: a pure data transform that runs off the editor's
 * thread (`runBackgroundTask`). Its input and output are structured-clone
 * data; byte buffers named in `transfer` move instead of being copied. A task
 * touches no document, scene, store or DOM: whatever cannot be cloned (a Yjs
 * type, a class instance) is encoded by the task and decoded by its caller.
 *
 * A large output can be sent ahead in PARTS (`context.emit`): each part is a
 * message of its own, so the caller's thread reads (deserializes) it in a
 * task of its own instead of the whole output in one.
 *
 * One module per task declares it with `defineBackgroundTask`, and the
 * registry (`backgroundTaskRegistry.ts`) lists it so the worker can run it.
 */
export interface BackgroundTaskResult<Output> {
  readonly output: Output;
  /** Buffers inside `output` to move to the caller. */
  readonly transfer?: readonly Transferable[];
}

export interface BackgroundTaskContext<Part = never> {
  /** Aborted once the caller gave up on this run. */
  readonly signal: AbortSignal;
  /** Send a part of the result ahead of the output; parts arrive in order. */
  emit(part: Part, transfer?: readonly Transferable[]): void;
}

export interface BackgroundTask<Input, Output, Part = never> {
  /** Unique across the registry; what the worker is asked to run. */
  readonly name: string;
  /**
   * The task reads a whole document: its run leaves the worker a heap of many
   * times the file, which the caller needs for writing the result. The worker
   * then stops as soon as no run is pending instead of staying warm.
   */
  readonly readsWholeDocument?: true;
  run(
    input: Input,
    context: BackgroundTaskContext<Part>,
  ): BackgroundTaskResult<Output> | Promise<BackgroundTaskResult<Output>>;
}

export function defineBackgroundTask<Input, Output, Part = never>(
  task: BackgroundTask<Input, Output, Part>,
): BackgroundTask<Input, Output, Part> {
  return task;
}

/** A task the worker does not know, or one that threw there. */
export class BackgroundTaskError extends Error {
  override name = 'BackgroundTaskError';
  /** The name of the error the task threw, when it threw one. */
  readonly causeName: string | undefined;
  constructor(message: string, causeName?: string) {
    super(message);
    this.causeName = causeName;
  }
}

/** The worker stopped (failed to start, crashed) with the run pending. */
export class BackgroundWorkerCrashed extends Error {
  override name = 'BackgroundWorkerCrashed';
}
