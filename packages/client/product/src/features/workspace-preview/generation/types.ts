import type {
  WorkspaceRef,
  WorkspaceDocumentSnapshot,
  WorkspaceId,
  WorkspacePreviewAsset,
} from '@repo/workspace';
import type { WorkspaceDocumentImageReader } from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { PreviewDocumentSize } from '../automaticPreviewBudget';

export interface WorkspacePreviewDocument {
  readonly ref: WorkspaceRef;
  readonly doc: PreviewDocumentSize & {
    isAwaitingAuthority(): boolean;
    captureSnapshot(): WorkspaceDocumentSnapshot;
    getUserPages(): readonly { id: string; name: string }[];
  };
  close(): Promise<void>;
}
export interface WorkspacePreviewSource {
  canRepair?(ref: WorkspaceRef): Promise<boolean>;
  open(
    ref: WorkspaceRef,
    signal?: AbortSignal,
  ): Promise<WorkspacePreviewDocument>;
}

/**
 * An immutable render input plus the first-page identity observed with it.
 * Keeping those values together prevents a later page reorder from being
 * committed under the bytes captured for an earlier document state.
 */
export interface WorkspacePreviewCheckpoint {
  snapshot: WorkspaceDocumentSnapshot;
  firstPageId: string | null;
  /** In-memory capability only; never persisted in the preview manifest. */
  imageReader?: WorkspaceDocumentImageReader;
}

export interface WorkspacePreviewRenderer {
  render(input: WorkspacePreviewRenderInput): Promise<WorkspacePreviewAsset>;
  destroy(): Promise<void>;
}

export interface WorkspacePreviewRenderInput {
  snapshot: WorkspaceDocumentSnapshot;
  imageReader?: WorkspaceDocumentImageReader;
  width: number;
  height: number;
  fillRatio: number;
  maxScale: number;
  background: string;
  /** The page to bake; the document's first page when absent. */
  pageId?: string;
}

/** The on-demand preview can request alpha independently of stored JPEG cards. */
export type PreviewRenderInput = WorkspacePreviewRenderInput & {
  format?: 'jpg' | 'png';
};

export type WorkspacePreviewGenerationResult =
  | { status: 'committed' }
  | { status: 'superseded' }
  | { status: 'up-to-date' }
  | { status: 'retry'; retryAt: number };

export interface WorkspacePreviewGenerationOptions {
  /** A final lifecycle flush has no future timer in which to retry. */
  readonly bypassMinInterval?: boolean;
}

export interface WorkspacePreviewGenerator {
  generateSnapshot(
    checkpoint: WorkspacePreviewCheckpoint,
    options?: WorkspacePreviewGenerationOptions,
  ): Promise<WorkspacePreviewGenerationResult>;
  repair(workspaceId: WorkspaceId): Promise<void>;
  close(): Promise<void>;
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
  subsetTag?: string;
  isFallback?: boolean;
}

export interface PreviewResources {
  images: readonly PreviewImageResource[];
  /** Images the page draws that could not be read (only when reporting them). */
  missingImages?: readonly string[];
  fonts: readonly PreviewFontResource[];
}

/** A rendered preview, and (when its images were reported) whether one was missing. */
export interface PreviewRenderResult<
  MimeType extends 'image/jpeg' | 'image/png' = 'image/jpeg',
> extends Omit<WorkspacePreviewAsset, 'mimeType'> {
  readonly mimeType: MimeType;
  readonly incomplete?: boolean;
}
