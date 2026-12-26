import type { SceneRasterizerBoundaryFailureV1 } from '@repo/renderer';

/** A snapshot or bundle error that names a size or count bound. */
const LIMIT_MESSAGE = /too many|too large|exceed|limit|budget/i;

/** Whether an error's message names a size or count bound rather than a fault. */
export function namesLimit(detail: string): boolean {
  return LIMIT_MESSAGE.test(detail);
}

/** A rasterizer failure that is the request running out of time or being cancelled. */
export function isTimeoutFailure(failure: unknown): boolean {
  if (typeof failure !== 'object' || failure === null) return false;
  const record = failure as { kind?: unknown; code?: unknown };
  return record.kind === 'cancelled' || record.code === 'deadline-exceeded';
}

/** One line naming a rasterizer failure, for a result's `detail`. */
export function describeRasterFailure(
  failure: SceneRasterizerBoundaryFailureV1,
): string {
  const kind =
    failure.kind === 'operation-failed'
      ? `${failure.kind} (${failure.operation}/${failure.code})`
      : 'resourceId' in failure
        ? `${failure.kind} ${failure.resourceId}`
        : failure.kind;
  return 'message' in failure ? `${kind}: ${failure.message}` : kind;
}
