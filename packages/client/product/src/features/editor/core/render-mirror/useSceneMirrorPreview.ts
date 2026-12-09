import { useCallback } from 'react';
import type { WorkspaceRef } from '@repo/workspace';
import {
  attachSceneMirrorPreview,
  type SceneMirrorOpening,
} from './sceneMirrorPreview';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import { workspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { resolveMainOpening } from '../workspace/mainOpening';

/**
 * A ref for the element that shows this device's last picture of
 * `workspaceId` while the file opens, on the page and through the camera
 * Main will open it with. The picture moves to whichever element holds it
 * next, so the loading surface hands it to the editor without loading it
 * twice.
 */
export function useSceneMirrorPreview(
  workspaceId: string | undefined,
  reference?: WorkspaceRef,
): (element: HTMLElement | null) => (() => void) | undefined {
  const editor = useEditorSpace();
  const tabOwner = useOptionalEditorTabsOwner();
  const identity =
    workspaceId === undefined
      ? undefined
      : workspaceViewIdentity(workspaceId, reference);
  const key = identity?.key;
  const legacyKey = identity?.legacyKey;
  return useCallback(
    (element: HTMLElement | null) => {
      if (!element || workspaceId === undefined || key === undefined)
        return undefined;
      const opening = (): SceneMirrorOpening | null => {
        if (!editor?.persistenceEnabled) return null;
        // The document is not loaded yet: its first page is left unnamed
        // (the picture says whether it was kept of it), and a page a Space
        // names is taken as there.
        const main = resolveMainOpening({
          workspaceId,
          key,
          legacyKey,
          savedView: editor.getMainViewState,
          tabs: tabOwner?.controller.getSnapshot(),
          firstPageId: undefined,
          hasPage: () => true,
          currentPageId: null,
        });
        return { pageId: main.pageId, cameras: main.cameras };
      };
      return attachSceneMirrorPreview(key, element, opening);
    },
    [editor, tabOwner, workspaceId, key, legacyKey],
  );
}
