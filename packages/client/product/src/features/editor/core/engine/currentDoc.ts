/**
 * Module-level singleton holding the currently-mounted `WorkspaceDoc`.
 *
 * The main session borrows an explicit document; legacy no-argument provider
 * callers resolve this compatibility publication at invocation. Its owner release
 * is generation-bound, including replacement views of the same canonical doc.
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
 *
 * Identity subscribers let non-React lifecycle owners invalidate authority that was captured from
 * the previous document. They are deliberately not document-revision subscriptions: ordinary
 * edits inside the same doc do not change which document owns an operation.
 */

import type { WorkspaceDoc } from '@repo/workspace';
import { devTrace, devTraceObjectId } from '@repo/shared';
import { ySyncPluginKey } from 'y-prosemirror';
import { attachEditingSessionsBridge } from '@/features/editor/core/workspace/editingSessionsBridge';

const moduleIdentity = {};
let current: WorkspaceDoc | null = null;
let publicationGeneration = 0;
let currentScope: AbortSignal | null = null;
let detachEditingBridge: (() => void) | null = null;
let detachPmOriginTracking: (() => void) | null = null;
const listeners = new Set<() => void>();

export function getCurrentDoc(): WorkspaceDoc | null {
  return current;
}

/** Observe only publication of a different current-document value. */
export function subscribeCurrentDoc(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setCurrentDoc(
  doc: WorkspaceDoc | null,
  scope?: AbortSignal,
): void {
  publicationGeneration++;
  const previous = current;
  devTrace('current-doc.set.begin', () => ({
    moduleId: devTraceObjectId(moduleIdentity, 'current-doc-module'),
    previousDoc: devTraceObjectId(current, 'doc'),
    nextDoc: devTraceObjectId(doc, 'doc'),
    previousHadEditingBridge: detachEditingBridge !== null,
    previousHadPmTracking: detachPmOriginTracking !== null,
  }));
  // Detach the previous doc's bridges BEFORE swapping the singleton —
  // otherwise a write under the old doc that fires after we re-point would
  // still flow into Zustand or shadow-track an obsolete origin.
  detachEditingBridge?.();
  detachEditingBridge = null;
  detachPmOriginTracking?.();
  detachPmOriginTracking = null;

  current = doc;
  currentScope = scope ?? null;

  if (doc) {
    detachEditingBridge = attachEditingSessionsBridge(doc);
    // Make ProseMirror text edits land on `doc.undo`. y-prosemirror's
    // `ySyncPlugin` writes through `Y.transact(..., ySyncPluginKey)` —
    // without this addition, the WorkspaceDoc-as-tracked-origin set would
    // miss every typing/marking transaction. Y.UndoManager's
    // `captureTimeout` (500ms) then naturally coalesces a burst of
    // keystrokes into one stack item.
    doc.undo.addTrackedOrigin(ySyncPluginKey);
    detachPmOriginTracking = () => doc.undo.removeTrackedOrigin(ySyncPluginKey);
  }
  if (previous !== doc) {
    for (const listener of listeners) listener();
  }
  devTrace('current-doc.set.end', () => ({
    moduleId: devTraceObjectId(moduleIdentity, 'current-doc-module'),
    currentDoc: devTraceObjectId(current, 'doc'),
    hasEditingBridge: detachEditingBridge !== null,
    hasPmTracking: detachPmOriginTracking !== null,
  }));
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    devTrace('current-doc.module-dispose', () => ({
      moduleId: devTraceObjectId(moduleIdentity, 'current-doc-module'),
      currentDoc: devTraceObjectId(current, 'doc'),
    }));
  });
}

/** Publish the main document; stale releases cannot detach a replacement's bridges. */
export function publishCurrentDoc(
  doc: WorkspaceDoc,
  scope?: AbortSignal,
): () => boolean {
  const generation = publicationGeneration + 1;
  setCurrentDoc(doc, scope);
  let released = false;
  return () => {
    if (released) return false;
    released = true;
    if (publicationGeneration !== generation) return false;
    setCurrentDoc(null);
    return true;
  };
}

/** Publication identity, including replacement views of the same canonical document. */
export function isCurrentDocScope(scope: AbortSignal): boolean {
  return currentScope === scope;
}
