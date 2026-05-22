/**
 * Module-level singleton holding the currently-mounted `WorkspaceDoc`.
 *
 * The `stateProvider` is constructed once at engine bootstrap, before a
 * WorkspaceDoc is available. Writes that need to be labeled for undo go
 * through `stateProvider.commit(label, fn)`, which reads this singleton at
 * call time and routes through `doc.atomic(label, fn)`.
 *
 * Bootstrap (`PrimaryLayout` / `main.tsx`) is the only place that should
 * call `setCurrentDoc`. Callers that need direct access to the doc should
 * use `useWorkspaceDoc()` via context instead — this module is a backdoor
 * for non-React code paths.
 *
 * Side effect: `setCurrentDoc` attaches / detaches the
 * `yEditingSessions ↔ useEditingStore` bridge. Co-locating this with the
 * current-doc singleton gives us one place that decides "this doc is now
 * driving the editor" — production (`useBootstrapWorkspace`) and tests
 * (`setCurrentDoc(doc)` in beforeEach) both pick up the bridge for free,
 * without each call site having to remember to wire it up.
 */

import type { WorkspaceDoc } from '@repo/workspace';
import { attachEditingSessionsBridge } from '@/features/editor/core/workspace/editingSessionsBridge';

let current: WorkspaceDoc | null = null;
let detachEditingBridge: (() => void) | null = null;

export function getCurrentDoc(): WorkspaceDoc | null {
  return current;
}

export function setCurrentDoc(doc: WorkspaceDoc | null): void {
  // Detach the previous doc's bridge BEFORE swapping the singleton —
  // otherwise a write under the old doc that fires after we re-point would
  // still flow into Zustand.
  detachEditingBridge?.();
  detachEditingBridge = null;
  current = doc;
  if (doc) {
    detachEditingBridge = attachEditingSessionsBridge(doc);
  }
}
