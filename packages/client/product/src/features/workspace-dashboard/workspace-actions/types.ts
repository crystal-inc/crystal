export type WorkspaceActionSurface =
  | { kind: 'recent' }
  | { kind: 'drafts' }
  | { kind: 'project' };

export type OpenWorkspaceDialog = 'rename' | 'move' | null;

export interface WorkspaceActionItemsModel {
  canShowProject: boolean;
  trashPending: boolean;
  onRename(): void;
  onMove(): void;
  onShowProject(): void;
  onExport(): void;
  onTrash(): void;
}
