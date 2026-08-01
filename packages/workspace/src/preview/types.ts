import type { ThumbnailReference, WorkspaceId } from '../catalog/types';

export type WorkspacePreviewPreset = 'workspace-card-v1';
export type WorkspacePreviewStatus =
  | 'fresh'
  | 'stale'
  | 'generating'
  | 'failed';

export interface WorkspacePreviewLease {
  id: string;
  workspaceId: WorkspaceId;
  sourceRevision: string;
  firstPageId: string | null;
  expiresAt: number;
}

export interface WorkspacePreviewManifest {
  workspaceId: WorkspaceId;
  preset: WorkspacePreviewPreset;
  rendererVersion: string;
  width: number;
  height: number;
  targetRevision: string | null;
  renderedRevision: string | null;
  firstPageId: string | null;
  reference: ThumbnailReference | null;
  status: WorkspacePreviewStatus;
  generatedAt: number | null;
  lastFailureAt: number | null;
  lease: WorkspacePreviewLease | null;
}

export interface WorkspacePreviewAsset {
  bytes: Uint8Array;
  /**
   * One format, fixed by the bake. The preview is an opaque, card-sized picture
   * of a document, so render-core's region export encodes JPEG and there is no
   * per-asset choice to carry — a repository stores the bytes alone and states
   * the type on read.
   */
  mimeType: 'image/jpeg';
}

export interface WorkspacePreviewRepository {
  getManifest(
    workspaceId: WorkspaceId,
    at: number,
  ): Promise<WorkspacePreviewManifest | null>;
  /**
   * Batch counterpart of {@link getManifest}, positional with `workspaceIds`.
   * A collection screen resolves one preview per card, so the port offers the
   * shape that lets an adapter answer them together.
   */
  getManifests(
    workspaceIds: readonly WorkspaceId[],
    at: number,
  ): Promise<(WorkspacePreviewManifest | null)[]>;
  readAsset(
    reference: ThumbnailReference,
  ): Promise<WorkspacePreviewAsset | null>;
  markStale(input: {
    workspaceId: WorkspaceId;
    sourceRevision: string;
    firstPageId: string | null;
    rendererVersion: string;
    preset: WorkspacePreviewPreset;
    width: number;
    height: number;
    at: number;
  }): Promise<WorkspacePreviewManifest>;
  beginGeneration(input: {
    workspaceId: WorkspaceId;
    sourceRevision: string;
    firstPageId: string | null;
    at: number;
    leaseMs: number;
  }): Promise<WorkspacePreviewLease | null>;
  commitGeneration(input: {
    lease: WorkspacePreviewLease;
    asset: WorkspacePreviewAsset;
    at: number;
  }): Promise<WorkspacePreviewManifest | null>;
  failGeneration(input: {
    lease: WorkspacePreviewLease;
    at: number;
  }): Promise<WorkspacePreviewManifest | null>;
  subscribe(listener: () => void): () => void;
}
