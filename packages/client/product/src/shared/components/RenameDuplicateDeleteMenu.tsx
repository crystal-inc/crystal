import type { ReactNode } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';

interface RenameDuplicateDeleteMenuProps {
  /** Row body — becomes the right-click trigger. */
  children: ReactNode;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /**
   * Disable the destructive Delete action — typically when this is the
   * last/only item in the list (deleting it would leave an empty state
   * the parent can't recover from cleanly).
   */
  disableDelete?: boolean;
  /** Classes for the trigger wrapper — a row that only wraps part of itself
   *  (e.g. a Set row's name button) needs the wrapper to keep its layout. */
  className?: string;
}

/**
 * Right-click context menu shared by every list-row that exposes the
 * standard "Rename / Duplicate / Delete" trio (page rows, token-set
 * rows, future similar lists). Wraps any row body — pair it with
 * `DraggableRow` for full drag + context-menu list-item UX.
 */
export function RenameDuplicateDeleteMenu({
  children,
  onRename,
  onDuplicate,
  onDelete,
  disableDelete = false,
  className,
}: RenameDuplicateDeleteMenuProps) {
  return (
    <ContextMenu>
      <ContextMenu.Trigger className={className}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
        <ContextMenu.Item onSelect={onDuplicate}>Duplicate</ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item
          onSelect={onDelete}
          destructive
          disabled={disableDelete}
        >
          Delete
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
