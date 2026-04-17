import type { SerializedSceneSnapshot } from '../scene/serialization';
import type { ViewportState } from '../geometry/types';
import type { SerializedVariableStore } from '../variables/types';

export type CanvasBackgroundPattern = 'dots' | 'plain';

export interface CanvasBackground {
  pattern: CanvasBackgroundPattern;
  color: string;
}

export interface WorkspaceSettings {
  canvasBackground: CanvasBackground;
}


export interface SerializedWorkspace {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  activePageId: string;
  pageIds: string[];
  settings: WorkspaceSettings;
  variables?: SerializedVariableStore;
  /** @deprecated Legacy field — kept for backwards-compatible deserialization. */
  canvasBackground?: CanvasBackground;
}

export interface SerializedPage {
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
  loadWorkspace(id: string): Promise<SerializedWorkspace | null>;
  saveWorkspace(workspace: SerializedWorkspace): Promise<void>;
  deleteWorkspace(id: string): Promise<void>;

  loadPage(id: string): Promise<SerializedPage | null>;
  savePage(page: SerializedPage): Promise<void>;
  deletePage(id: string): Promise<void>;
  deletePagesForWorkspace(workspaceId: string): Promise<void>;
}
