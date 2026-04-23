/**
 * Module-level singleton holding the currently-mounted `WorkspaceDoc`.
 *
 * The `stateProvider` is constructed once at engine bootstrap, before a
 * WorkspaceDoc is available. Writes that need to be labeled for undo go
 * through `stateProvider.commit(label, fn)`, which reads this singleton at
 * call time and routes through `doc.labeledTransact(label, fn)`.
 *
 * Bootstrap (`PrimaryLayout` / `main.tsx`) is the only place that should
 * call `setCurrentDoc`. Callers that need direct access to the doc should
 * use `useWorkspaceDoc()` via context instead — this module is a backdoor
 * for non-React code paths.
 */

import type { WorkspaceDoc } from '@repo/workspace';

let current: WorkspaceDoc | null = null;

export function getCurrentDoc(): WorkspaceDoc | null {
  return current;
}

export function setCurrentDoc(doc: WorkspaceDoc | null): void {
  current = doc;
}
