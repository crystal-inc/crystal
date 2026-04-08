import { useDraggable } from '@repo/ui-kit/list/drag';
import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { PageRow } from './PageRow';
import { DropLine } from './DropLine';

interface DraggablePageRowProps {
  pageId: string;
  name: string;
  isActive: boolean;
  isEditing: boolean;
  isLastPage: boolean;
  onActivate: () => void;
  onStartRename: () => void;
  onRename: (name: string) => void;
  onEditComplete: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  insertLineBefore: boolean;
  insertLineAfter: boolean;
}

export function DraggablePageRow({
  pageId,
  name,
  isActive,
  isEditing,
  isLastPage,
  onActivate,
  onStartRename,
  onRename,
  onEditComplete,
  onDuplicate,
  onDelete,
  insertLineBefore,
  insertLineAfter,
}: DraggablePageRowProps) {
  const { ref, isDragging } = useDraggable(pageId);

  return (
    <div
      ref={ref}
      data-page-id={pageId}
      className={`relative mx-2 ${isDragging ? 'opacity-40' : ''}`}
    >
      {insertLineBefore && <DropLine position="top" />}
      <ContextMenu>
        <ContextMenu.Trigger>
          <PageRow
            name={name}
            isActive={isActive}
            isEditing={isEditing}
            onActivate={onActivate}
            onStartRename={onStartRename}
            onRename={onRename}
            onEditComplete={onEditComplete}
          />
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={onStartRename}>Rename</ContextMenu.Item>
          <ContextMenu.Item onSelect={onDuplicate}>Duplicate</ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item onSelect={onDelete} destructive disabled={isLastPage}>
            Delete
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
      {insertLineAfter && <DropLine position="bottom" />}
    </div>
  );
}
