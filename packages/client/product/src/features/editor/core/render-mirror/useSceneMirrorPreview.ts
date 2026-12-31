import { useCallback } from 'react';
import type { WorkspaceRef } from '@repo/workspace';
import { getOptionalClientHost } from '@/platform/clientHostRegistry';
import { bootstrapBundledFonts } from '../fonts/bootstrapBundledFonts';
import {
  attachSceneMirrorPreview,
  type SceneMirrorOpening,
} from './sceneMirrorPreview';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { workspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { resolveMainOpening } from '../workspace/mainOpening';

/**
 * Starts what the canvas of any local file needs and no document decides: the
 * bundled fonts and the compiled text measurement module. Both are shared, so
 * asking again costs nothing. The canvas awaits them itself and asks again for
 * one that failed.
 */
function prepareLocalCanvas(): void {
  const renderer = getOptionalClientHost()?.renderer;
  if (renderer?.kind !== 'native') return;
  void renderer.prepareTextMeasurement?.().catch(() => undefined);
  void bootstrapBundledFonts().catch(() => undefined);
}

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
  const identity =
    workspaceId === undefined
      ? undefined
      : workspaceViewIdentity(workspaceId, reference);
  const key = identity?.key;
  const legacyKey = identity?.legacyKey;
  const local = reference?.origin.kind === 'local';
  return useCallback(
    (element: HTMLElement | null) => {
      if (!element || workspaceId === undefined || key === undefined)
        return undefined;
      if (local) prepareLocalCanvas();
      const opening = (): SceneMirrorOpening | null => {
        if (!editor?.persistenceEnabled) return null;
        // The document is not loaded yet: its first page is left unnamed
        // (the picture says whether it was kept of it).
        const main = resolveMainOpening({
          workspaceId,
          key,
          legacyKey,
          savedView: editor.getMainViewState,
          firstPageId: undefined,
        });
        return { pageId: main.pageId, cameras: main.cameras };
      };
      return attachSceneMirrorPreview(key, element, opening);
    },
    [editor, workspaceId, key, legacyKey, local],
  );
}
