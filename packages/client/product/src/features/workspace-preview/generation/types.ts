import type {
  WorkspaceDoc,
  WorkspaceDocumentSnapshot,
  WorkspaceId,
  WorkspacePreviewAsset,
} from '@repo/workspace';

export interface WorkspacePreviewSource {
  open(workspaceId: WorkspaceId): Promise<WorkspaceDoc>;
}

/**
 * An immutable render input plus the first-page identity observed with it.
 * Keeping those values together prevents a later page reorder from being
 * committed under the bytes captured for an earlier document state.
 */
export interface WorkspacePreviewCheckpoint {
  snapshot: WorkspaceDocumentSnapshot;
  firstPageId: string | null;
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

export interface WorkspacePreviewGenerator {
  markSnapshotStale(checkpoint: WorkspacePreviewCheckpoint): Promise<void>;
  generateSnapshot(
    checkpoint: WorkspacePreviewCheckpoint,
    at: number,
  ): Promise<'committed' | 'superseded' | 'busy'>;
  repair(workspaceId: WorkspaceId, at: number): Promise<void>;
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
