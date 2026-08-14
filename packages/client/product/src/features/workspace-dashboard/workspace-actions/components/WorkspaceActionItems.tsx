import { ContextMenu } from '@repo/ui-kit/overlays';
import type { WorkspaceActionItemsModel } from '../types';

export function WorkspaceActionItems({
  canShowProject,
  trashPending,
  onRename,
  onMove,
  onShowProject,
  onTrash,
}: WorkspaceActionItemsModel) {
  return (
    <>
      <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
      <ContextMenu.Item onSelect={onMove}>Move…</ContextMenu.Item>
      {canShowProject ? (
        <ContextMenu.Item onSelect={onShowProject}>
          Show in project
        </ContextMenu.Item>
      ) : null}
      <ContextMenu.Separator />
      <ContextMenu.Item onSelect={onTrash} destructive disabled={trashPending}>
        Move to trash
      </ContextMenu.Item>
    </>
  );
}
