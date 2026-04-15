import type { SerializedSceneSnapshot } from '../scene/serialization';
import type { ViewportState } from '../geometry/types';

export type CanvasBackgroundPattern = 'dots' | 'plain';

export interface CanvasBackground {
  pattern: CanvasBackgroundPattern;
  color: string;
}

export interface Workspace {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  activePageId: string;
  pageIds: string[];
  canvasBackground: CanvasBackground;
}

export interface Page {
  id: string;
  workspaceId: string;
  name: string;
  scene: SerializedSceneSnapshot;
  viewport: ViewportState;
}

export interface WorkspaceMetadata {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  pageCount: number;
}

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
