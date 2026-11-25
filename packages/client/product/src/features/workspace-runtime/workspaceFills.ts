/**
 * Files still being filled before they may open: a web page being imported
 * into a file created for it. Opening such a file waits for its fill, on the
 * file's own loading surface; a failed fill fails the opening, and opening it
 * again (the failure screen's retry, or later from the dashboard) runs the
 * fill again. Nothing opens an empty or half-filled file in the editor.
 *
 * An in-flight work registry, keyed by workspace id, for the app's lifetime.
 */

/** A file's fill failed; `message` is user copy. */
export class WorkspaceFillError extends Error {
  override name = 'WorkspaceFillError';
  constructor(message: string, cause: unknown) {
    super(message, { cause });
  }
}

interface Fill {
  run: () => Promise<void>;
  describeFailure: (error: unknown) => string;
  attempt: Promise<void>;
  failed: boolean;
}

const fills = new Map<string, Fill>();

function start(workspaceId: string, fill: Fill): void {
  fill.failed = false;
  const attempt = fill.run().then(
    () => {
      if (fills.get(workspaceId) === fill) fills.delete(workspaceId);
    },
    (error: unknown) => {
      console.error('Filling the file failed:', error);
      fill.failed = true;
      throw new WorkspaceFillError(fill.describeFailure(error), error);
    },
  );
  // Nobody may be waiting yet; the rejection is answered to whoever waits.
  attempt.catch(() => {});
  fill.attempt = attempt;
}

/** Fill `workspaceId` with `run` now; opening it waits until it is done. */
export function runWorkspaceFill(
  workspaceId: string,
  run: () => Promise<void>,
  describeFailure: (error: unknown) => string,
): void {
  const fill: Fill = {
    run,
    describeFailure,
    attempt: Promise.resolve(),
    failed: false,
  };
  fills.set(workspaceId, fill);
  start(workspaceId, fill);
}

/**
 * Resolves once `workspaceId` may open: at once when nothing fills it.
 * A fill that failed before is run again. Rejects with `WorkspaceFillError`.
 */
export function awaitWorkspaceFill(workspaceId: string): Promise<void> {
  const fill = fills.get(workspaceId);
  if (!fill) return Promise.resolve();
  if (fill.failed) start(workspaceId, fill);
  return fill.attempt;
}

/** Whether `workspaceId` is being filled (or its fill failed and is owed). Tests and diagnostics. */
export function isWorkspaceFilling(workspaceId: string): boolean {
  return fills.has(workspaceId);
}
