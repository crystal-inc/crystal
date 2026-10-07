import { useMountEffect } from '@repo/shared/react';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  useOptionalCanvasSession,
  CanvasSessionProvider,
} from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { TextEditorOverlay } from '@/features/text-editor/TextEditorOverlay';
import { EditorImagePlacer } from '../canvas/EditorImagePlacer';
import { EditorDropOverlay } from '../canvas/EditorDropOverlay';
import { EditorCanvasRoot } from './CanvasRoot';
import { useCanvasSessionStatus } from '@/features/editor/core/workspace/useCanvasSessionStatus';

/** The Page action supplies a canvas adapter; the pane container knows no document. */
export function useOpenPageBeside() {
  const editor = useEditorSpace();
  const main = useOptionalCanvasSession();
  return (pageId: string) => {
    if (!editor || !main) return;
    const page = main.document.getPage(pageId);
    if (!page || page === main.binding.getPage()) return;
    const descriptor = {
      viewId: crypto.randomUUID(),
      paneId: 'side',
      resource: { kind: 'canvas', key: `${main.document.id}:${page.id}` },
    };
    const owned = createPageCanvasSession(
      main.document,
      page,
      descriptor,
      () => editor.space.getFocusedViewId() === descriptor.viewId,
    );
    editor.open({
      adapter: owned.session.content,
      close: owned.close,
      render: <PageCanvas key={descriptor.viewId} owned={owned} />,
    });
  };
}
function PageCanvas({
  owned,
}: {
  owned: ReturnType<typeof createPageCanvasSession>;
}) {
  const editor = useEditorSpace();
  const status = useCanvasSessionStatus(owned.session);
  useMountEffect(() => {
    const releaseState = owned.attach();
    const releaseContent = editor!.space.register(owned.session.content);
    return () => {
      releaseContent();
      releaseState();
    };
  });
  return (
    <CanvasSessionProvider value={owned.session}>
      <EditorCanvasRoot>
        <EditorDropOverlay />
        <EditorImagePlacer />
        <TextEditorOverlay />
        {status.kind === 'fatal' ? (
          <div
            role='alert'
            className='absolute inset-0 z-30 flex items-center justify-center bg-background p-6 text-label'
          >
            Canvas unavailable: {status.reason}
          </div>
        ) : null}
      </EditorCanvasRoot>
    </CanvasSessionProvider>
  );
}
