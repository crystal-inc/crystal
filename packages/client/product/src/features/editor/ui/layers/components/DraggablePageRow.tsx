import { DraggableRow } from '@/shared/components/DraggableRow';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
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
      dataAttribute='data-page-id'
      insertLineBefore={insertLineBefore}
      insertLineAfter={insertLineAfter}
    >
      <RenameDuplicateDeleteMenu
        onRename={onStartRename}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
        disableDelete={isLastPage}
      >
        <PageRow
          name={name}
          isActive={isActive}
          isEditing={isEditing}
          canDelete={!isLastPage}
          onActivate={onActivate}
          onStartRename={onStartRename}
          onRename={onRename}
          onEditComplete={onEditComplete}
          onDelete={onDelete}
        />
      </RenameDuplicateDeleteMenu>
    </DraggableRow>
  );
}
