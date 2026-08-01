import { createContext, use } from 'react';
import type {
  WorkspacePreviewRepository,
  WorkspacePreviewStatus,
} from '@repo/workspace';
import type {
  WorkspacePreviewMutationOptions,
  WorkspacePreviewQueryOptions,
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
  queryOptions: WorkspacePreviewQueryOptions;
  mutationOptions: WorkspacePreviewMutationOptions;
}

export const WorkspacePreviewContext =
  createContext<WorkspacePreviewContextValue | null>(null);

export function useWorkspacePreviewRuntime(): WorkspacePreviewContextValue {
  const value = use(WorkspacePreviewContext);
  if (!value) {
    throw new Error(
      'useWorkspacePreviewRuntime must be used within WorkspacePreviewProvider.',
    );
  }
  return value;
}
