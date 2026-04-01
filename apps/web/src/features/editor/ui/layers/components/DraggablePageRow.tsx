import { useDraggable } from '@repo/ui-kit/list/drag';
import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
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

function DropLine({ position }: { position: 'top' | 'bottom' }) {
  return (
    <div
      className={`absolute left-2 right-2 h-0.5 pointer-events-none ${position === 'top' ? '-top-px' : '-bottom-px'}`}
    >
      <div className="absolute inset-0 bg-primary rounded-full" />
      <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full border-2 border-primary bg-transparent" />
    </div>
  );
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
