import type { WorkspaceDoc } from '@repo/workspace';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';
import type { CanvasSession } from './canvasSession';
import type { createEditorSpace } from '../editor-space/editorSpace';
import { settlePageChoice } from '../operations/pages/showPage';

/** Main compatibility ownership stays independent of bootstrap and session factories. */
export const mainCanvasSession = createPublishedCapability<{
  session: CanvasSession;
  space: ReturnType<typeof createEditorSpace>;
}>('main-canvas-session');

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
 * Puts the canvas in front of whatever covers it, such as a browser tab, with the page chosen last:
 * what the caller shows there next comes after that choice.
 */
export function showMainCanvas(): void {
  settlePageChoice();
  mainCanvasSession.read()?.space.focus('main-canvas');
}

/** A published editor owns key routing even when its focused content cannot handle this key. */
export function dispatchFocusedEditorKeydown(event: KeyboardEvent): boolean {
  const owner = mainCanvasSession.read();
  if (!owner) return false;
  if (owner.session.binding.isCurrent()) owner.space.handleKeydown(event);
  return true;
}
