import { useCallback } from 'react';
import { attachSceneMirrorPreview } from './sceneMirrorPreview';

/**
 * A ref for the element that shows this device's last picture of
 * `workspaceId` while the file opens. The picture moves to whichever element
 * holds it next, so the loading surface hands it to the editor without
 * loading it twice.
 */
export function useSceneMirrorPreview(
  workspaceId: string | undefined,
): (element: HTMLElement | null) => (() => void) | undefined {
  return useCallback(
    (element: HTMLElement | null) =>
      element && workspaceId
        ? attachSceneMirrorPreview(workspaceId, element)
        : undefined,
    [workspaceId],
  );
}
