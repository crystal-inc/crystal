import type { ReactNode } from 'react';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { createPageCanvasSession } from '../workspace/createPageCanvasSession';

/** Resolve the canonical Page and own its view lifetime; rendering is supplied by the UI adapter. */
export function useOpenPageCanvasBeside(
  render: (owned: ReturnType<typeof createPageCanvasSession>) => ReactNode,
) {
  const editor = useEditorSpace();
  const main = useOptionalCanvasSession();
  return (pageId: string) => {
    if (!editor || !main || !main.binding.isCurrent()) return;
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
      render: render(owned),
    });
  };
}
