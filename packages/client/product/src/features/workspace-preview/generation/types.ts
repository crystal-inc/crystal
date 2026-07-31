import type {
  WorkspaceDoc,
  WorkspaceDocumentSnapshot,
  WorkspaceId,
  WorkspacePreviewAsset,
} from '@repo/workspace';

export interface WorkspacePreviewSource {
  open(workspaceId: WorkspaceId): Promise<WorkspaceDoc>;
}

export interface WorkspacePreviewRenderer {
  render(input: {
    snapshot: WorkspaceDocumentSnapshot;
    width: number;
    height: number;
    fillRatio: number;
    background: string;
  }): Promise<WorkspacePreviewAsset>;
  destroy(): Promise<void>;
}

export interface PreviewImageResource {
  src: string;
  bytes: Uint8Array;
}

export interface PreviewFontResource {
  family: string;
  weight: number;
  italic: boolean;
  bytes: Uint8Array;
}

export interface PreviewResources {
  images: readonly PreviewImageResource[];
  fonts: readonly PreviewFontResource[];
}
