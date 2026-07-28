import type { ComponentType, LazyExoticComponent } from 'react';
import type { WorkspaceCatalog } from '@repo/workspace';

export type ProductScreen<Props> =
  | ComponentType<Props>
  | LazyExoticComponent<ComponentType<Props>>;

export interface EditorScreenProps {
  workspaceId: string;
}

export interface ProductScreens {
  editor?: ProductScreen<EditorScreenProps>;
  workspacePicker?: ProductScreen<Record<string, never>>;
}

export interface WorkspaceCatalogQueryOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  staleTime: number;
  refetchOnWindowFocus: boolean;
  retry: boolean | number;
}

export interface WorkspaceCatalogMutationOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
}

export interface WorkspaceCatalogService {
  createWorkspaceCatalog(): Promise<WorkspaceCatalog>;
  queryOptions: WorkspaceCatalogQueryOptions;
  mutationOptions: WorkspaceCatalogMutationOptions;
}

export interface ProductServices {
  workspaceCatalog: WorkspaceCatalogService;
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
