import { useMainCanvasSession } from '@/features/editor/core/workspace/useMainCanvasSession';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import type { ReactNode } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useUndoKeyboard } from '@/features/editor/core/workspace/useUndoKeyboard';
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo';
import { usePageChangeExitEditing } from '@/features/editor/core/workspace/usePageChangeExitEditing';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';

/** Installs editor-wide workspace and keyboard hooks. */
export function EditorProvider({ children }: { children: ReactNode }) {
  const doc = useWorkspaceDoc();
  const { session, history } = useMainCanvasSession();
  useUndoKeyboard(doc, history);
  useUndoSelectionSidecar(doc, session.binding);
  usePageChangeExitEditing(session.binding);
  useSelectionShortcuts(session.binding.isCurrent);

  return (
    <CanvasSessionProvider value={session}>{children}</CanvasSessionProvider>
  );
}
