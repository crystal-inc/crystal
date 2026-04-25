import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { DraggableRow } from '@/shared/components/DraggableRow';
import { PageRow } from './PageRow';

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
  return (
    <DraggableRow
      id={pageId}
      dataAttribute="data-page-id"
      className="mx-2"
      insertLineBefore={insertLineBefore}
      insertLineAfter={insertLineAfter}
    >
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
    </DraggableRow>
  );
}
