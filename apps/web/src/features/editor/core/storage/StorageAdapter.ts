import type { Workspace, Page, WorkspaceMetadata } from '../types/workspace';

export interface StorageAdapter {
  listWorkspaces(): Promise<WorkspaceMetadata[]>;
  loadWorkspace(id: string): Promise<Workspace | null>;
  saveWorkspace(workspace: Workspace): Promise<void>;
  deleteWorkspace(id: string): Promise<void>;

  loadPage(id: string): Promise<Page | null>;
  savePage(page: Page): Promise<void>;
  deletePage(id: string): Promise<void>;
  deletePagesForWorkspace(workspaceId: string): Promise<void>;
}
