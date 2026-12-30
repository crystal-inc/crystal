import type {
  WorkspacePreviewRepository,
  WorkspaceOrigin,
  WorkspacePreviewStatus,
} from '@repo/workspace';
import type {
  ProductMutationOptions,
  ProductQueryOptions,
} from '@/composition';
import {
  createAcquisitionContext,
  type AcquisitionState,
} from '@/shared/acquisition/createAcquisitionContext';
import type { WorkspacePreviewGenerator } from '../generation/types';
import type { WorkspacePreviewUrlRegistry } from '../storage/WorkspacePreviewUrlRegistry';

export interface WorkspacePreviewView {
  src: string | null;
  hasPreview: boolean;
  needsRepair: boolean;
  status: WorkspacePreviewStatus | 'missing';
}

/** Everything a preview consumer reads, whether it bakes or only displays. */
export interface WorkspacePreviewRuntime {
  repository: WorkspacePreviewRepository;
  origin?: WorkspaceOrigin;
  policy?: 'hosted-passive';
  /**
   * Names this runtime's views in the query cache, and no other runtime's. A view holds object
   * URLs of `urlRegistry`, which die with the runtime while the cache lives on: a reopened catalog
   * that shared the name would hand its cards dead URLs, and nothing would refetch them.
   */
  scopeKey?: string;
  assertActive?: () => void;
  /** `null` when this host cannot bake previews; see `previewRenderer.ts`. */
  generator: WorkspacePreviewGenerator | null;
  urlRegistry: WorkspacePreviewUrlRegistry;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

/**
 * The preview-runtime acquisition: one runtime, derived from whichever catalog
 * is ready, published from the moment the provider mounts.
 *
 * It stays `loading` for as long as the catalog is, because the runtime reads
 * and writes that catalog's preview repository. Nothing downstream separates
 * "no catalog yet" from "no runtime yet": both mean there is nothing to bake
 * through.
 */
export const workspacePreviewRuntimeAcquisition =
  createAcquisitionContext<WorkspacePreviewRuntime>('WorkspacePreviewRuntime');

export type WorkspacePreviewRuntimeState =
  AcquisitionState<WorkspacePreviewRuntime>;

export const WorkspacePreviewRuntimeContext =
  workspacePreviewRuntimeAcquisition.Context;

/** The preview runtime when one is published, otherwise `null`. */
export const useOptionalWorkspacePreviewRuntime =
  workspacePreviewRuntimeAcquisition.useOptionalValue;

export const useWorkspacePreviewRuntime =
  workspacePreviewRuntimeAcquisition.useValue;

/**
 * Waits for the runtime at the preview image or checkpoint lifecycle.
 */
export const RequireWorkspacePreviewRuntime =
  workspacePreviewRuntimeAcquisition.Require;
