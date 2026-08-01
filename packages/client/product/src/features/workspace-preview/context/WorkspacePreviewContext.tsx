import { createContext, use } from 'react';
import type {
  WorkspacePreviewRepository,
  WorkspacePreviewStatus,
} from '@repo/workspace';
import type {
  ProductMutationOptions,
  ProductQueryOptions,
} from '@/composition';
import type { WorkspacePreviewGenerator } from '../generation/types';
import type { WorkspacePreviewUrlRegistry } from '../storage/WorkspacePreviewUrlRegistry';

export interface WorkspacePreviewView {
  src: string | null;
  hasPreview: boolean;
  needsRepair: boolean;
  status: WorkspacePreviewStatus | 'missing';
}

export interface WorkspacePreviewContextValue {
  repository: WorkspacePreviewRepository;
  /** `null` when this host cannot bake previews — see `previewRenderer.ts`. */
  generator: WorkspacePreviewGenerator | null;
  urlRegistry: WorkspacePreviewUrlRegistry;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export const WorkspacePreviewContext =
  createContext<WorkspacePreviewContextValue | null>(null);

/** The preview runtime when one is mounted, otherwise `null`. */
export function useOptionalWorkspacePreviewRuntime(): WorkspacePreviewContextValue | null {
  return use(WorkspacePreviewContext);
}

export function useWorkspacePreviewRuntime(): WorkspacePreviewContextValue {
  const value = use(WorkspacePreviewContext);
  if (!value) {
    throw new Error(
      'useWorkspacePreviewRuntime must be used within WorkspacePreviewProvider.',
    );
  }
  return value;
}
