import { storedWorkspaceRefKey } from '@/features/workspace-runtime/storedWorkspaceRef';
import type { CanvasResourceDescriptor } from '../editor-space/editorSpace';
import type { EditorPane } from './EditorSpaceContext';

/** Active canvas tabs from the owning file, in panel order. */
export function panelSpaceCanvases(
  panes: readonly EditorPane[],
  documentId: string,
  workspaceKey: string | undefined,
) {
  return panes.flatMap((pane) => {
    if (pane.hidden) return [];
    const adapter = pane.tabs.find(
      (tab) => tab.adapter.descriptor.viewId === pane.activeViewId,
    )?.adapter;
    if (
      !adapter ||
      adapter.signal.aborted ||
      adapter.descriptor.resource.kind !== 'canvas'
    )
      return [];
    const resource = adapter.descriptor.resource as CanvasResourceDescriptor;
    return resource.workspaceId === documentId &&
      (!resource.reference ||
        storedWorkspaceRefKey(resource.reference) === workspaceKey)
      ? [{ adapter, resource }]
      : [];
  });
}
