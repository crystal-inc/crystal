import { usePageThumbnailBaking } from '@/features/editor/core/hooks/usePageThumbnailBaking';
import { useEditorTabsBinding } from '@/features/editor/core/hooks/useEditorTabsBinding';
import {
  EditorTabsProvider,
  useOptionalEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { restoreWorkspaceCanvasContent } from '@/features/editor/core/hooks/useOpenWorkspaceCanvasBeside';
import { BrowserView } from './BrowserView';
import { WorkspaceCanvas } from './WorkspaceCanvas';
import { getClientHost } from '@/platform';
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
import { usePageEditorSpaceAnchor } from '@/features/editor/core/workspace/usePageEditorSpaceAnchor';
import type { CanvasStateBinding } from '@/features/editor/core/engine/canvasStateBinding';

/** Installs editor-wide workspace and keyboard hooks. */
export function EditorProvider({ children }: { children: ReactNode }) {
  const owner = useOptionalEditorTabsOwner();
  if (owner) return <ReadyEditorProvider>{children}</ReadyEditorProvider>;
  return (
    <EditorTabsProvider
      ownerId='standalone'
      createBrowser={(paneId, url, workspaceId, codeProject) =>
        createBrowserContent(
          getClientHost().browser,
          (request) => <BrowserView request={request} />,
          url,
          { paneId, workspaceId, codeProject },
        )
      }
      createCanvas={(workspaceId, pageId, title) =>
        restoreWorkspaceCanvasContent(
          {
            descriptor: {
              viewId: crypto.randomUUID(),
              paneId: 'side',
              resource: {
                kind: 'canvas',
                key: workspaceId + ':' + pageId,
                workspaceId,
                pageId,
              },
            },
            title,
            viewState: null,
          },
          (request) => <WorkspaceCanvas request={request} />,
        )
      }
    >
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

  return (
    <CanvasSessionProvider value={session}>
      {editor ? (
        <>
          <PageAnchor documentId={doc.id} binding={session.binding} />
          {children}
        </>
      ) : (
        <EditorSpaceProvider space={space}>
          <PageAnchor documentId={doc.id} binding={session.binding} />
          {children}
        </EditorSpaceProvider>
      )}
    </CanvasSessionProvider>
  );
}

/** Inside whichever space provider is in force, so it registers with that one. */
function PageAnchor({
  documentId,
  binding,
}: {
  documentId: string;
  binding: CanvasStateBinding;
}) {
  useEditorTabsBinding();
  usePageEditorSpaceAnchor(documentId, binding);
  usePageThumbnailBaking();
  return null;
}
