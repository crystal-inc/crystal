import type { ComponentType, LazyExoticComponent } from 'react';
import type { WorkspaceCatalog } from '@repo/workspace';
import type {
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from './features/workspace-preview/generation/types';

export type ProductScreen<Props> =
  | ComponentType<Props>
  | LazyExoticComponent<ComponentType<Props>>;

export interface EditorScreenProps {
  workspaceId: string;
}

export interface ProductScreens {
  editor?: ProductScreen<EditorScreenProps>;
}

export interface WorkspaceCatalogQueryOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  staleTime: number;
  refetchOnWindowFocus: boolean;
  retry: boolean | number;
}

export interface WorkspaceCatalogMutationOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  retry: boolean | number;
}

export interface WorkspaceCatalogService {
  createWorkspaceCatalog(): Promise<WorkspaceCatalog>;
  queryOptions: WorkspaceCatalogQueryOptions;
  mutationOptions: WorkspaceCatalogMutationOptions;
}

export interface WorkspacePreviewQueryOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  staleTime: number;
  refetchOnWindowFocus: boolean;
  retry: boolean | number;
}

export interface WorkspacePreviewMutationOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  retry: boolean | number;
}

export interface WorkspacePreviewService {
  /**
   * `null` when this host cannot bake previews. Reading and displaying an
   * already-generated preview stays available either way.
   */
  createRenderer(): WorkspacePreviewRenderer | null;
  createSource(): WorkspacePreviewSource;
  queryOptions: WorkspacePreviewQueryOptions;
  mutationOptions: WorkspacePreviewMutationOptions;
}

export interface ProductServices {
  workspaceCatalog: WorkspaceCatalogService;
  workspacePreview: WorkspacePreviewService;
}

/**
 * Endpoint-owned product substitutions.
 *
 * Shared behavior stays in the product package. An app only fills a slot when
 * that screen needs an endpoint-specific implementation or dependencies.
 */
export interface ProductComposition {
  screens: ProductScreens;
  services: ProductServices;
}
