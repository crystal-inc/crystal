import { useMountEffect } from '@repo/shared/react';
import {
  useWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
} from './WorkspaceDocContext';
import {
  persistWorkspaceRef,
  parseStoredWorkspaceRefKey,
  storedWorkspaceRefKey,
} from '@/features/workspace-runtime/storedWorkspaceRef';
import type { CanvasStateBinding } from '../engine/canvasStateBinding';
import { useEditorSpace } from './EditorSpaceContext';

/**
 * The anchor key of one page of one document. Side panes opened beside Main
 * remember it, so a split belongs to the page it was made on — the split tab
 * is that page's tab.
 */
export function pageEditorSpaceAnchor(documentId: string, pageId: string) {
  return `page:${documentId}:${pageId}`;
}

/** Restores the workspace ownership of a legacy tab saved beside a page. */
export function workspaceIdFromPageEditorSpaceAnchor(
  anchor: string | null,
): string | undefined {
  if (!anchor?.startsWith('page:')) return undefined;
  const end = anchor.lastIndexOf(':');
  if (end <= 'page:'.length) return undefined;
  const key = anchor.slice('page:'.length, end);
  if (!key.startsWith('[')) return key;
  try {
    return parseStoredWorkspaceRefKey(key).workspaceId;
  } catch {
    return undefined;
  }
}

/**
 * Tells the editor space which page Main is on, for as long as this editor is
 * mounted. Registered once: the space subscribes to the page store itself, so
 * changing page re-renders only what reads the anchor.
 */
export function usePageEditorSpaceAnchor(
  documentId: string,
  binding: CanvasStateBinding,
) {
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const origin = useOptionalWorkspaceDocumentBinding();
  const key = origin
    ? storedWorkspaceRefKey(persistWorkspaceRef(origin.ref))
    : documentId;
  useMountEffect(() => {
    const page = binding.state.page;
    const prefix = pageEditorSpaceAnchor(key, '');
    const legacy = pageEditorSpaceAnchor(documentId, '');
    return editor?.registerAnchor({
      upgrade:
        origin?.ref.origin.kind === 'hosted'
          ? (anchor) =>
              anchor.startsWith(legacy)
                ? prefix + anchor.slice(legacy.length)
                : anchor
          : undefined,
      get: () => {
        const pageId = page.getState().activePageId;
        return pageId === null ? null : pageEditorSpaceAnchor(key, pageId);
      },
      subscribe: (listener) => {
        const stopPage = page.subscribe((next, previous) => {
          if (next.activePageId !== previous.activePageId) listener();
        });
        // A deleted page takes the split made on it along.
        const stopPages = doc.subscribePages(listener);
        return () => {
          stopPage();
          stopPages();
        };
      },
      exists: (anchor) =>
        !anchor.startsWith(prefix) ||
        doc.getPage(anchor.slice(prefix.length)) !== undefined,
    });
  });
}
