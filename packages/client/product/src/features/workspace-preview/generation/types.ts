import type {
  WorkspaceRef,
  WorkspaceDoc,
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
 * A local card names a revision, not a second copy of the file. The generator
 * owns a lease while rendering and validates the revision before publication.
 * Detached previews retain the independent immutable snapshot contract.
 */
type CardIdentity = Pick<WorkspaceDocumentSnapshot, 'workspaceId' | 'revision'>;
export interface WorkspacePreviewCheckpoint {
  snapshot:
    | WorkspaceDocumentSnapshot
    | (CardIdentity & { readonly localRef: WorkspaceRef });
  firstPageId: string | null;
  /** In-memory capability only; never persisted in the preview manifest. */
  imageReader?: WorkspaceDocumentImageReader;
}

export interface WorkspacePreviewRenderer {
  render(input: WorkspacePreviewRenderInput): Promise<WorkspacePreviewAsset>;
  destroy(): Promise<void>;
}

export interface WorkspacePreviewRenderInput {
  snapshot:
    | WorkspaceDocumentSnapshot
    | (CardIdentity & { readonly document: WorkspaceDoc });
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
  fonts: readonly PreviewFontResource[];
}

export interface PreviewRenderResult<
  MimeType extends 'image/jpeg' | 'image/png' = 'image/jpeg',
> extends Omit<WorkspacePreviewAsset, 'mimeType'> {
  readonly mimeType: MimeType;
}
