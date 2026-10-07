import type { WorkspaceDoc } from '@repo/workspace';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';
import type { CanvasSession } from './canvasSession';

/** Main compatibility ownership stays independent of bootstrap and session factories. */
export const mainCanvasSession = createPublishedCapability<CanvasSession>(
  'main-canvas-session',
);

/** A shared canonical editing slot belongs to the focused live view's local editor. */
export function canMainAdoptEditingSession(document: WorkspaceDoc): boolean {
  const session = mainCanvasSession.read();
  // Legacy bootstrap-only callers retain their existing single-view bridge.
  if (!session) return true;
  return (
    session.document === document &&
    session.binding.isCurrent() &&
    (session.state.acceptsCommands?.() ?? true)
  );
}
