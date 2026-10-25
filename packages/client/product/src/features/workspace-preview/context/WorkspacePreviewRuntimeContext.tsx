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
  scopeKey?: string;
  assertActive?: () => void;
  /** `null` when this host cannot bake previews — see `previewRenderer.ts`. */
  generator: WorkspacePreviewGenerator | null;
  urlRegistry: WorkspacePreviewUrlRegistry;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

/**
 * The preview-runtime acquisition — one runtime, derived from whichever catalog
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
 * Withholds its subtree until a preview runtime is published.
 *
 * The runtime is derived from the catalog and appears after it, so consumers
 * that require one — the collections that draw workspace cards, and the
 * editor's checkpoint lifecycle — declare that here rather than each one having
 * to survive the gap.
 */
export const RequireWorkspacePreviewRuntime =
  workspacePreviewRuntimeAcquisition.Require;
