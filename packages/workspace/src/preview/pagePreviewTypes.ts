import type { ThumbnailReference, WorkspaceId } from '../catalog/types';
import type { WorkspacePreviewAsset } from './types';

/**
 * Page previews are the per-page pictures a file's page picker shows. They are
 * stored beside the file's own preview but are a separate record per page: one
 * page's edit replaces one picture, never the whole file's.
 */
export type PagePreviewPreset = 'page-card-v1';

export const PAGE_PREVIEW_PRESET: PagePreviewPreset = 'page-card-v1';
export const PAGE_PREVIEW_WIDTH = 720;
export const PAGE_PREVIEW_HEIGHT = 450;

export interface PagePreviewRecord {
  workspaceId: WorkspaceId;
  pageId: string;
  preset: PagePreviewPreset;
  /** What the picture was rendered from; a writer compares it, a reader never interprets it. */
  fingerprint: string;
  reference: ThumbnailReference;
  width: typeof PAGE_PREVIEW_WIDTH;
  height: typeof PAGE_PREVIEW_HEIGHT;
  /** Rendered with something missing (an image that could not be read). */
  incomplete: boolean;
  renderedAt: number;
}

export interface PagePreviewReader {
  /** Every stored page record of the file, in no particular order. */
  list(workspaceId: WorkspaceId): Promise<readonly PagePreviewRecord[]>;
  readAsset(
    reference: ThumbnailReference,
  ): Promise<WorkspacePreviewAsset | null>;
  /** Reports the file whose page records changed. */
  subscribe(listener: (workspaceId: WorkspaceId) => void): () => void;
}

export interface PagePreviewWriter {
  /** Replaces the page's record only if its stored fingerprint still equals `expected` (null = none). */
  commit(input: {
    workspaceId: WorkspaceId;
    pageId: string;
    expected: string | null;
    fingerprint: string;
    incomplete: boolean;
    asset: WorkspacePreviewAsset;
    at: number;
  }): Promise<PagePreviewRecord | null>;
  /** Deletes the records (and pictures) of every page not listed. */
  retain(workspaceId: WorkspaceId, pageIds: readonly string[]): Promise<void>;
  /** Deletes one page's record (and picture); a page without one is left as it is. */
  remove(workspaceId: WorkspaceId, pageId: string): Promise<void>;
}

/** A catalog that renders its own pages (local) also writes; a hosted one only reads. */
export type PagePreviewRepository = PagePreviewReader &
  Partial<PagePreviewWriter>;
