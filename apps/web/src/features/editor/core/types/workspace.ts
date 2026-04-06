import type { SerializedSceneSnapshot } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';

export interface Workspace {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  activePageId: string;
  pageIds: string[];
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
