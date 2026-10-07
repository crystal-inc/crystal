import { useMainCanvasSession } from '@/features/editor/core/workspace/useMainCanvasSession';
import {
  useEditorSpace,
  EditorSpaceProvider,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import type { ReactNode } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useUndoKeyboard } from '@/features/editor/core/workspace/useUndoKeyboard';
import { useUndoSelectionSidecar } from '@/features/editor/core/workspace/useUndo';
import { usePageChangeExitEditing } from '@/features/editor/core/workspace/usePageChangeExitEditing';
import { useKeyDown } from '@repo/shared/react';

/** Installs editor-wide workspace and keyboard hooks. */
export function EditorProvider({ children }: { children: ReactNode }) {
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const { session, space, history } = useMainCanvasSession();
  useUndoKeyboard(doc, history);
  useUndoSelectionSidecar(doc, session.binding, session.state.acceptsCommands);
  usePageChangeExitEditing(session.binding);
  useKeyDown(space.handleKeydown);

  return (
    <CanvasSessionProvider value={session}>
      {editor ? (
        children
      ) : (
        <EditorSpaceProvider space={space} main={session.content}>
          {children}
        </EditorSpaceProvider>
      )}
    </CanvasSessionProvider>
  );
}
