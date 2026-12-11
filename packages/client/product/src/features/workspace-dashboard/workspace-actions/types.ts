export type WorkspaceActionSurface =
  | { kind: 'recent' }
  | { kind: 'drafts' }
  | { kind: 'shared-with-me' }
  | { kind: 'project' };

export type OpenWorkspaceDialog =
  'rename' | 'move' | 'share' | 'duplicate' | null;

export interface WorkspaceActionItemsModel {
  canShowProject: boolean;
  canRename?: boolean;
  canMove?: boolean;
  canTrash?: boolean;
  canExport?: boolean;
  canShare?: boolean;
  canDuplicate?: boolean;
  onShare?(): void;
  onDuplicate?(): void;
  trashPending: boolean;
  onRename(): void;
  onMove(): void;
  onShowProject(): void;
  onExport(): void;
  onTrash(): void;
}
