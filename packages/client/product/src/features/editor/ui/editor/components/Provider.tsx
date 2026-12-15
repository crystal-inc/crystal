import { useEditorTabsBinding } from '@/features/editor/core/hooks/useEditorTabsBinding';
import {
  EditorTabsProvider,
  useOptionalEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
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
import { McpWorkspaceAttachment } from '@/features/mcp-host/ui/McpWorkspaceAttachment';

/** Installs editor-wide workspace and keyboard hooks. */
export function EditorProvider({ children }: { children: ReactNode }) {
  const owner = useOptionalEditorTabsOwner();
  if (owner) return <ReadyEditorProvider>{children}</ReadyEditorProvider>;
  return (
    <EditorTabsProvider ownerId='standalone'>
      <ReadyEditorProvider>{children}</ReadyEditorProvider>
    </EditorTabsProvider>
  );
}
function ReadyEditorProvider({ children }: { children: ReactNode }) {
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const { session, space, history } = useMainCanvasSession();
  useUndoKeyboard(doc, history);
  useUndoSelectionSidecar(doc, session.binding, session.state.acceptsCommands);
  usePageChangeExitEditing(session.binding);
  useKeyDown(space.handleKeydown);

  const content = (
    <>
      <EditorTabsBinding />
      <McpWorkspaceAttachment document={doc} />
      {children}
    </>
  );
  return (
    <CanvasSessionProvider value={session}>
      {editor ? (
        content
      ) : (
        <EditorSpaceProvider space={space}>{content}</EditorSpaceProvider>
      )}
    </CanvasSessionProvider>
  );
}

/** Keeps the tab strip following the open document. */
function EditorTabsBinding() {
  useEditorTabsBinding();
  return null;
}
