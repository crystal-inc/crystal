import type { OperationResult } from '@repo/workspace/operations';

/**
 * Surface a fire-and-forget surface-op failure so a swallowed `{ ok: false }`
 * (no active doc / no target node) or a rejected `doc.atomic` (an `AtomicError`
 * rollback) is never silent. Property-panel write bindings that don't await the
 * op (`add`/`update`/`remove` a layout grid, constraint, export row, …) pass the
 * returned promise here instead of `void`-ing it — the op stays fire-and-forget,
 * the failure gets logged.
 */
export function reportOpFailure<T>(
  promise: Promise<OperationResult<T>>,
  action: string,
): void {
  promise
    .then((result) => {
      if (!result.ok) console.error(`${action} failed:`, result.error);
    })
    .catch((err: unknown) => console.error(`${action} failed:`, err));
}
