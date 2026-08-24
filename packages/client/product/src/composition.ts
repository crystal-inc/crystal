import type { ComponentType, LazyExoticComponent } from 'react';
import type { WorkspaceCatalog } from '@repo/workspace';
import type {
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from './features/workspace-preview/generation/types';
import type { ConversationApplication } from './features/conversations/application/createConversationApplication';

export type ProductScreen<Props> =
  | ComponentType<Props>
  | LazyExoticComponent<ComponentType<Props>>;

export interface EditorScreenProps {
  workspaceId: string;
  conversationId?: string;
}

export interface ProductScreens {
  editor?: ProductScreen<EditorScreenProps>;
}

/** Data-layer policy a host injects; identical for every product service. */
export interface ProductQueryOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  staleTime: number;
  refetchOnWindowFocus: boolean;
  retry: boolean | number;
}

export interface ProductMutationOptions {
  networkMode: 'online' | 'always' | 'offlineFirst';
  retry: boolean | number;
}

export interface WorkspaceCatalogService {
  createWorkspaceCatalog(): Promise<WorkspaceCatalog>;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export interface WorkspacePreviewService {
  /**
   * `null` when this host cannot bake previews. Reading and displaying an
   * already-generated preview stays available either way.
   */
  createRenderer(): WorkspacePreviewRenderer | null;
  createSource(): WorkspacePreviewSource;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export interface ConversationService {
  application: ConversationApplication;
  queryOptions: ProductQueryOptions;
  mutationOptions: ProductMutationOptions;
}

export interface ProductServices {
  workspaceCatalog: WorkspaceCatalogService;
  workspacePreview: WorkspacePreviewService;
  conversations: ConversationService;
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
