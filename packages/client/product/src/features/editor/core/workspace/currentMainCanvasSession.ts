import type { WorkspaceDoc } from '@repo/workspace';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';
import type { CanvasSession } from './canvasSession';
import type { createEditorSpace } from '../editor-space/editorSpace';

/** Main compatibility ownership stays independent of bootstrap and session factories. */
export const mainCanvasSession = createPublishedCapability<{
  session: CanvasSession;
  space: ReturnType<typeof createEditorSpace>;
}>('main-canvas-session');

const MAIN_CANVAS_VIEW = 'main-canvas';

/** Mounted canvas sessions for this exact document acquisition. */
export function getLiveDocumentCanvasSessions(
  document: WorkspaceDoc,
): CanvasSession[] {
  const sessions: CanvasSession[] = [];
  for (const view of mainCanvasSession.read()?.space.getViews() ?? []) {
    const session = view.canvasSession?.();
    if (session?.document === document && session.binding.isCurrent())
      sessions.push(session);
  }
  return sessions;
}

/** A shared canonical editing slot belongs to the focused live view's local editor. */
export function canMainAdoptEditingSession(document: WorkspaceDoc): boolean {
  const session = mainCanvasSession.read()?.session;
  // Legacy bootstrap-only callers retain their existing single-view bridge.
  if (!session) return true;
  return (
    session.document === document &&
    session.binding.isCurrent() &&
    (session.state.acceptsCommands?.() ?? true)
  );
}

/**
 * Whether the main canvas takes commands now: not while a prototype plays on it,
 * nor while a browser tab covers it.
 */
export function mainCanvasAcceptsCommands(): boolean {
  return mainCanvasSession.read()?.session.state.acceptsCommands?.() ?? true;
}

/** Puts the canvas in front of whatever covers it, such as a browser tab. */
export function showMainCanvas(): void {
  mainCanvasSession.read()?.space.focus(MAIN_CANVAS_VIEW);
}

/** Calls `covered` when something else, such as a browser tab, comes in front of the canvas. */
export function onMainCanvasCovered(covered: () => void): () => void {
  const space = mainCanvasSession.read()?.space;
  if (!space) return () => {};
  return space.subscribe(() => {
    const front = space.getFocusedViewId();
    if (front !== null && front !== MAIN_CANVAS_VIEW) covered();
  });
}

/** A published editor owns key routing even when its focused content cannot handle this key. */
export function dispatchFocusedEditorKeydown(event: KeyboardEvent): boolean {
  const owner = mainCanvasSession.read();
  if (!owner) return false;
  if (owner.session.binding.isCurrent()) owner.space.handleKeydown(event);
  return true;
}
