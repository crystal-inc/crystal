import { ContextMenu } from '@repo/ui-kit/overlays';
import type { WorkspaceActionItemsModel } from '../types';

export function WorkspaceActionItems({
  canShowProject,
  canRename = true,
  canMove = true,
  canTrash = true,
  canExport = true,
  canShare = false,
  canDuplicate = false,
  canFavorite = false,
  favorite = false,
  onShare,
  onDuplicate,
  onFavorite,
  trashPending,
  onRename,
  onMove,
  onShowProject,
  onExport,
  onTrash,
}: WorkspaceActionItemsModel) {
  return (
    <>
      {canRename ? (
        <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
      ) : null}
      {canMove ? (
        <ContextMenu.Item onSelect={onMove}>Move…</ContextMenu.Item>
      ) : null}
      {canShare && onShare ? (
        <ContextMenu.Item onSelect={onShare}>Share…</ContextMenu.Item>
      ) : null}
      {canDuplicate && onDuplicate ? (
        <ContextMenu.Item onSelect={onDuplicate}>
          Duplicate to Drafts
        </ContextMenu.Item>
      ) : null}
      {canFavorite && onFavorite ? (
        <ContextMenu.Item onSelect={onFavorite}>
          {favorite ? 'Remove from favorites' : 'Add to favorites'}
        </ContextMenu.Item>
      ) : null}
      {canShowProject ? (
        <ContextMenu.Item onSelect={onShowProject}>
          Show in project
        </ContextMenu.Item>
      ) : null}
      {canExport ? (
        <ContextMenu.Item onSelect={onExport}>Export .crystal</ContextMenu.Item>
      ) : null}
      <ContextMenu.Separator />
      {canTrash ? (
        <ContextMenu.Item
          onSelect={onTrash}
          destructive
          disabled={trashPending}
        >
          Move to trash
        </ContextMenu.Item>
      ) : null}
    </>
  );
}
